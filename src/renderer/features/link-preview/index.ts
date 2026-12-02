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
