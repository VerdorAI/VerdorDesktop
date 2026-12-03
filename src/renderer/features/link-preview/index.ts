/**
 * `[Renderer]` 幽篁桌面端会话链接五路智能路由、SSRF 预检、LRU 缓存与统一悬浮预览体系入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），统一承载对话消息与 Markdown 渲染链中的超链接交互，
 * 遵循 `design/0015` 架构约束与多层安全隔离边界。
 *
 * ## 核心能力分组
 *
 * - **五路路由与安全预检**：{@link classifyLinkTarget}、{@link parseLocalFileHref}、
 *   {@link matchPluginLinkRules}、{@link compilePluginPattern}、{@link matchBuiltinEntityHref}、
 *   {@link isPreviewablePublicWebUrl}、{@link isIncompleteStreamdownHref}、
 *   {@link extractDisplayHost}、{@link stripUrlFragment}；
 * - **卡片预览缓存与视口预取**：{@link LinkPreviewCache}、{@link linkPreviewCache}、
 *   {@link LINK_PREVIEW_CACHE_CAPACITY}、{@link buildLinkPreviewCacheKey}、{@link stripUrlHash}、
 *   {@link isPrefetchableRouteKind}、{@link isCoarsePointerDevice}、
 *   {@link useLinkPreviewEntry}、{@link useLinkPreviewPrefetch}；
 * - **本地文件片段切片与缓存**：{@link FileHoverCard}、{@link FileSnippetCache}、
 *   {@link defaultFileSnippetCache}、{@link sliceFilePreviewWindow}、{@link formatFileReference}、
 *   {@link setFileSnippetSource}、{@link getFileSnippetSource}、{@link defaultSessionFileSnippetSource}
 *   及 `FILE_PREVIEW_*` 预算常量；
 * - **跨行虚拟锚点与 UI 组件**：{@link SmartThreadLink}、{@link PluginLinkRulesContext}、
 *   {@link LinkHoverCard}、{@link LinkContextMenu}、{@link deriveLinkCitationText}、
 *   {@link UniversalLinkCard}、{@link getLinkCardToneStyle}、{@link createInlineVirtualAnchor}、
 *   {@link clusterClientRectsByLine}、{@link resolveInlineAnchorRect}。
 *
 * ## 安全边界与生命周期契约
 *
 * - **流式零 RPC 防护**：`streamdown:incomplete-link` 与空链接直接渲染为静态 `<span>`，
 *   不挂载 PreviewCard 也不发起网络/IPC 调用；
 * - **前端 SSRF 预拦截**：{@link isPreviewablePublicWebUrl} 与 Daemon 规则对齐，在发起 `PreviewLink`
 *   前拒绝对环回地址、IP 字面量、非默认端口、含认证凭据 URL 及保留内网后缀的预览预取；
 * - **双层缓存边界**：{@link linkPreviewCache} 维持 250 容量节点隔离 LRU 并在 `UNIMPLEMENTED` 时按节点熔断；
 *   {@link defaultFileSnippetCache} 维持 15s TTL / 64 条目 / 1 MiB 内存上限；
 * - **原生视图遮挡与监听清理**：{@link useLinkPreviewPrefetch} 在卸载时断开 `IntersectionObserver`；
 *   {@link LinkHoverCard} 与 {@link LinkContextMenu} 在卸载时自动复位 `ui.store` 遮挡计数与布尔标志。
 *
 * @example
 * ```tsx
 * import type { PluginLinkPatternRule } from '@shared/types/index';
 * import { SmartThreadLink, PluginLinkRulesContext } from '@/features/link-preview';
 *
 * function MessageMarkdown({ rules }: { rules: readonly PluginLinkPatternRule[] }) {
 *   return (
 *     <PluginLinkRulesContext.Provider value={rules}>
 *       <SmartThreadLink href="https://verdor.dev/docs">幽篁文档</SmartThreadLink>
 *     </PluginLinkRulesContext.Provider>
 *   );
 * }
 * ```
 *
 * @packageDocumentation
 */

export {
  classifyLinkTarget,
  compilePluginPattern,
  extractDisplayHost,
  isIncompleteStreamdownHref,
  isPreviewablePublicWebUrl,
  matchBuiltinEntityHref,
  matchPluginLinkRules,
  parseLocalFileHref,
  stripUrlFragment,
  type BuiltinLinkTarget,
  type ClassifiedLinkTarget,
  type ClassifyLinkOptions,
  type FileLinkTarget,
  type LinkRouteKind,
  type PluginLinkMatch,
} from './linkRouter';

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
  LinkPreviewCache,
  buildLinkPreviewCacheKey,
  isCoarsePointerDevice,
  isPrefetchableRouteKind,
  linkPreviewCache,
  stripUrlHash,
  useLinkPreviewEntry,
  useLinkPreviewPrefetch,
  type LinkPreviewEntry,
  type LinkPreviewEntryStatus,
  type PreviewLinkFetcher,
  type UseLinkPreviewPrefetchOptions,
} from './useLinkPreviewCache';

export {
  UniversalLinkCard,
  getLinkCardToneStyle,
  type LinkCardToneTokens,
  type UniversalLinkCardProps,
} from './UniversalLinkCard';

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
  defaultFileSnippetCache,
  defaultSessionFileSnippetSource,
  formatFileReference,
  getFileSnippetSource,
  setFileSnippetSource,
  sliceFilePreviewWindow,
  type FileHoverCardProps,
  type FilePreviewWindow,
  type FileSnippetReadParams,
  type FileSnippetResult,
  type FileSnippetSource,
  type SlicedFileLine,
} from './FileHoverCard';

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
  type LinkHoverCardProps,
} from './LinkHoverCard';

export {
  PluginLinkRulesContext,
  SmartThreadLink,
  type SmartThreadLinkProps,
} from './SmartThreadLink';
